import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import type { Project } from '../../src/core/model';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { openEngineComponentMenu } from './engine-component-menu-editor';
import { openDisclosureAncestors } from './ui-disclosures';
import { openUiPrefabLibrary } from './ui-design-controls';

export function addEngineComponentBuiltinFixture(project: Project) {
  const rootId = 'qa_builtin_badge_object', imageId = 'qa_builtin_badge_image';
  const assetId = 'qa_item_art_02';
  assert.ok(project.assets.some(asset => asset.id === assetId && asset.kind === 'image'));
  assert.ok(!project.ui.components.some(component => component.id === rootId || component.id === imageId));
  insertUiObject(project, 'ui:say', undefined, { name: '角标验收对象', x: .81, y: .16, width: .16, height: .14 }).id = rootId;
  addUiObjectComponent(project, 'ui:say', rootId, 'image', {
    name: '角标验收图像', imageMode: 'color', style: { background: '#255867' },
  }).id = imageId;
  return { rootId, imageId, assetId };
}

type Fixture = ReturnType<typeof addEngineComponentBuiltinFixture>;
interface Controls {
  select: (id: string) => Promise<void>;
  save: () => Promise<Project>;
  capture: (name: string) => Promise<void>;
  narrowTo199: () => Promise<unknown>;
}

async function openDetails(details: Locator) {
  await openDisclosureAncestors(details);
  if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  await expect(details).toHaveJSProperty('open', true);
}

export async function checkEngineComponentBuiltin(page: Page, { rootId, imageId, assetId, select, save, capture, narrowTo199 }: Fixture & Controls) {
  const inspector = page.locator('.ui-inspector:visible');
  const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
  const cornerType = 'ui.cornerBadge', baseLabel = '新到', overrideLabel = '本地短签';
  await select(rootId);
  const { cards, menu, search } = await openEngineComponentMenu(page, rootId);
  const member = cards.locator(`[data-ui-object-component="${imageId}"]`);
  const fields = member.locator(`[data-ui-builtin-fields="${cornerType}"]`);
  const overlay = page.locator(`.ui-component[data-component-id="${imageId}"] [data-ui-builtin-overlay]`);
  await search.fill('角标尺寸');
  await menu.locator(`[data-ui-add-group="builtin"] [data-ui-add-option="${cornerType}"]`).click();
  await expect(menu).toBeHidden();
  await openDisclosureAncestors(fields);
  await fields.getByLabel('角标图片', { exact: true }).selectOption(assetId);
  await fields.getByLabel('短标签', { exact: true }).fill(baseLabel);
  await fields.getByLabel('角标位置', { exact: true }).selectOption('bottomLeft');
  const scale = fields.getByLabel('角标尺寸', { exact: true });
  await scale.fill('0.35'); await scale.press('Tab');
  await expect(overlay).toContainText(baseLabel);
  await expect.poll(() => overlay.locator('img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  const geometry = await overlay.evaluate(element => {
    const bounds = element.getBoundingClientRect(), group = element.firstElementChild!.getBoundingClientRect(), image = element.querySelector('img')!.getBoundingClientRect();
    return { left: group.left - bounds.left, bottom: bounds.bottom - group.bottom, ratio: image.width / Math.min(bounds.width, bounds.height) };
  });
  assert.ok(Math.abs(geometry.left) <= 1 && Math.abs(geometry.bottom) <= 1 && Math.abs(geometry.ratio - .35) < .015, JSON.stringify(geometry));
  const mount = (await save()).ui.components.find(item => item.id === imageId)?.scriptBehaviors?.find(item => item.builtin?.type === cornerType);
  assert.ok(mount?.builtin);
  assert.deepEqual(mount.builtin.fields, { asset: assetId, label: baseLabel, position: 'bottomLeft', scale: .35 });
  assert.equal(mount.graphId, '');
  await expect(overlay).toHaveAttribute('data-ui-builtin-overlay', mount.id);
  await capture('builtin-corner-badge-canvas');

  await button(member, '移除图标角标').click();
  await expect(fields).toHaveCount(0); await expect(overlay).toHaveCount(0);
  await button(page, '撤销').click();
  await expect(overlay).toContainText(baseLabel);
  await expect(fields.getByLabel('角标位置', { exact: true })).toHaveValue('bottomLeft');

  const prefabName = '角标验收预制体';
  await select(rootId);
  const library = await openUiPrefabLibrary(page);
  await library.getByLabel('新预制体名称', { exact: true }).fill(prefabName);
  await button(library, '从选中控件创建').click();
  await expect(library.getByRole('status').filter({ hasText: '预制体已创建' })).toBeVisible();
  assert.ok(await library.evaluate(element => element.getBoundingClientRect().width) >= 800);
  await capture('builtin-prefab-created');
  await button(library, '放入当前页面').click(); await expect(library).toHaveCount(0);
  const placed = await save();
  const prefab = placed.ui.prefabs?.find(item => item.name === prefabName);
  assert.ok(prefab);
  const prefabImage = prefab.components.find(item => item.kind === 'image' && item.objectId === prefab.rootId);
  const instance = placed.ui.prefabInstances?.find(item => item.prefabId === prefab.id);
  assert.ok(prefabImage && instance);
  await select(instance.rootId);
  const panel = inspector.locator('details[data-ui-inspector-group="prefab"]');
  await openDetails(panel);
  const expose = panel.locator('summary').filter({ hasText: /^公开当前控件字段$/ }).locator('xpath=..');
  await openDetails(expose);
  await expose.getByLabel('公开来源控件', { exact: true }).selectOption(prefabImage.id);
  await expose.getByLabel('公开的控件字段', { exact: true }).selectOption('scriptBehaviors.ui.cornerBadge.fields.label');
  await expose.getByLabel('公开字段名称', { exact: true }).fill('上架短签');
  await button(expose, '添加公开字段').click();
  await button(panel, '检查预制体更新').click();
  await button(panel, '应用预制体更新').click();
  const published = panel.getByLabel('公开字段 上架短签', { exact: true });
  await expect(published).toHaveValue(baseLabel);
  await published.fill(overrideLabel); await published.press('Tab');
  const updated = await save();
  const instanceImage = updated.ui.components.find(item => item.id === instance.ids[prefabImage.id]);
  assert.equal(instanceImage?.scriptBehaviors?.[0].builtin?.fields.label, overrideLabel);
  assert.equal(updated.ui.components.find(item => item.id === imageId)?.scriptBehaviors?.[0].builtin?.fields.label, baseLabel);
  assert.equal(updated.ui.prefabs?.find(item => item.id === prefab.id)?.components.find(item => item.id === prefabImage.id)?.scriptBehaviors?.[0].builtin?.fields.label, baseLabel);

  await narrowTo199();
  const scroller = page.locator('.ui-inspector-shell .inspector-scroll:visible');
  await expect.poll(() => scroller.evaluate(element => [element.clientWidth, element.scrollWidth])).toEqual([199, 199]);
  await published.scrollIntoViewIfNeeded();
  await capture('builtin-prefab-public-field-199');
}
